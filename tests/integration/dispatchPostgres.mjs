import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import { PostgresOutboxStore } from "../../src/agent_gateway/delivery/outboxStore.mjs";
import { PostgresJobStore } from "../../src/agent_gateway/jobs/jobStore.mjs";
import { RunManager } from "../../src/agent_gateway/application/jobCoordinator.mjs";
import { MigrationRunner } from "../../src/agent_gateway/persistence/migrator.mjs";
import { PgDatabase } from "../../src/agent_gateway/persistence/pgDatabase.mjs";

class DelayedProcessManager extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Set();
    this.opening = 0;
    this.peakOpening = 0;
    this.failNext = true;
  }

  activeCount() {
    return this.sessions.size;
  }

  async open({ conversationId }) {
    this.opening += 1;
    this.peakOpening = Math.max(this.peakOpening, this.opening);
    await delay(20);
    this.opening -= 1;
    if (this.failNext) {
      this.failNext = false;
      throw Object.assign(new Error("open failed"), {
        errorCode: "CODEX_OPEN_FAILED",
      });
    }
    this.sessions.add(conversationId);
  }

  async send() {}
  async close(conversationId) {
    this.sessions.delete(conversationId);
  }
}

const database = new PgDatabase({
  host: requiredEnvironment("REL3_DATABASE_HOST"),
  port: Number.parseInt(requiredEnvironment("REL3_DATABASE_PORT"), 10),
  name: requiredEnvironment("REL3_DATABASE_NAME"),
  user: requiredEnvironment("REL3_DATABASE_USER"),
  credential: requiredEnvironment("REL3_DATABASE_PASSWORD"),
});
await new MigrationRunner(database).migrate();

const bindings = new Map();
for (let index = 0; index < 8; index += 1) {
  const userId = `user-rel3-${index}`;
  const projectId = `project-rel3-${index}`;
  const conversationId = `conversation-rel3-${index}`;
  await database.query(
    "INSERT INTO users (id, external_identity_hash) VALUES ($1, $2)",
    [userId, `hash-rel3-${index}`],
  );
  await database.query(
    "INSERT INTO projects (id, user_id, relative_path, initialization_status) VALUES ($1, $2, $3, 'ready')",
    [projectId, userId, `${userId}/${projectId}`],
  );
  await database.query(
    "INSERT INTO conversations (id, user_id, project_id) VALUES ($1, $2, $3)",
    [conversationId, userId, projectId],
  );
  bindings.set(`hash-rel3-${index}`, {
    user: { id: userId },
    project: { id: projectId, userId, path: "/tmp" },
    conversation: { id: conversationId, userId, projectId },
  });
}

const processManager = new DelayedProcessManager();
const outboxStore = new PostgresOutboxStore(database);
const jobStore = new PostgresJobStore(database, undefined, { outboxStore });
const manager = new RunManager({
  provisioner: {
    ensure: async (event) => bindings.get(event.externalIdentityHash),
  },
  conversationStore: {
    findById: async (conversationId) =>
      [...bindings.values()].find(
        (binding) => binding.conversation.id === conversationId,
      )?.conversation ?? null,
  },
  projectResolver: {
    resolve: async (userId, projectId) => ({
      id: projectId,
      userId,
      path: "/tmp",
    }),
    scholarAioEnvironment: () => ({}),
  },
  jobStore,
  processManager,
  maxConcurrentProcesses: 2,
  maxQueuedJobs: 20,
});

await Promise.all(
  Array.from({ length: 8 }, (_, index) =>
    manager.submit({
      inboundEventId: null,
      externalIdentityHash: `hash-rel3-${index}`,
      text: `task ${index}`,
    }),
  ),
);

assert.equal(processManager.peakOpening, 1);
assert.equal(processManager.activeCount(), 2);
assert.equal(await jobCount("failed"), 1);
assert.equal(await jobCount("running"), 2);
assert.equal(await jobCount("queued"), 5);

const completedConversation = [...processManager.sessions][0];
await manager.handleProcessEvent({
  conversationId: completedConversation,
  type: "turn_completed",
  status: "completed",
});
assert.equal(processManager.activeCount(), 2);
assert.equal(await jobCount("completed"), 1);
assert.equal(await jobCount("running"), 2);
assert.equal(await jobCount("queued"), 4);

await database.close();

process.stdout.write("REL3_POSTGRES_ACCEPTANCE=PASS\n");

async function jobCount(status) {
  const result = await database.query(
    "SELECT count(*) AS count FROM jobs WHERE status = $1",
    [status],
  );
  return Number.parseInt(result.rows[0].count, 10);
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
