import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { PostgresJobStore } from "../../src/agent_gateway/jobs/jobStore.mjs";
import { RunManager } from "../../src/agent_gateway/application/jobCoordinator.mjs";

class MemoryJobStore {
  constructor() {
    this.jobs = [];
    this.nextId = 1;
  }

  async count(status) {
    return this.jobs.filter((job) => job.status === status).length;
  }

  async create(input) {
    const duplicate = this.jobs.find(
      (job) => job.inboundEventId === input.inboundEventId,
    );
    if (duplicate) return { created: false, job: duplicate };
    const job = { id: `job-${this.nextId++}`, ...input, status: "queued" };
    this.jobs.push(job);
    return { created: true, job };
  }

  async recoverInterrupted() {
    return [];
  }

  async claimNext() {
    const job = this.jobs.find((candidate) => candidate.status === "queued");
    if (!job) return null;
    job.status = "starting";
    return job;
  }

  async markRunning(jobId) {
    this.jobs.find((job) => job.id === jobId).status = "running";
  }

  async finish(jobId, status, details) {
    Object.assign(
      this.jobs.find((job) => job.id === jobId),
      { status, ...details },
    );
  }
}

class FakeProcessManager extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Set();
    this.sent = [];
  }

  activeCount() {
    return this.sessions.size;
  }
  async open({ conversationId }) {
    this.sessions.add(conversationId);
  }
  async send(conversationId, prompt) {
    this.sent.push({ conversationId, prompt });
  }
  async cancel() {}
  async close(conversationId) {
    this.sessions.delete(conversationId);
  }
}

function managerFixture({ maxConcurrentProcesses = 1 } = {}) {
  const conversations = new Map();
  let projectNumber = 0;
  const processManager = new FakeProcessManager();
  const jobStore = new MemoryJobStore();
  const manager = new RunManager({
    provisioner: {
      ensure: async (event, { forceNew }) => {
        const user = { id: event.externalIdentityHash };
        let conversation = forceNew ? null : conversations.get(user.id);
        let project;
        if (!conversation) {
          project = { id: `project-${++projectNumber}`, userId: user.id };
          conversation = {
            id: `conversation-${project.id}`,
            userId: user.id,
            projectId: project.id,
          };
          conversations.set(user.id, conversation);
        } else {
          project = { id: conversation.projectId, userId: user.id };
        }
        return { user, project, conversation, created: !forceNew };
      },
    },
    conversationStore: {
      findById: async (id) =>
        [...conversations.values()].find(
          (conversation) => conversation.id === id,
        ),
    },
    projectResolver: {
      resolve: async (userId, projectId) => ({ id: projectId, userId }),
      scholarAioEnvironment: () => ({}),
    },
    jobStore,
    processManager,
    maxConcurrentProcesses,
    maxQueuedJobs: 20,
    timeoutSeconds: 1,
  });
  return { manager, processManager, jobStore };
}

test("duplicate inbound event creates only one job", async () => {
  const { manager, processManager, jobStore } = managerFixture();
  const event = {
    inboundEventId: "event-1",
    externalIdentityHash: "user-1",
    text: "hello",
  };
  await manager.submit(event);
  await manager.submit(event);
  assert.equal(jobStore.jobs.length, 1);
  processManager.emit("event", {
    conversationId: "conversation-project-1",
    type: "turn_completed",
    status: "completed",
  });
  await new Promise((resolve) => setImmediate(resolve));
});

test("global process limit queues the second conversation", async () => {
  const { manager, processManager, jobStore } = managerFixture({
    maxConcurrentProcesses: 1,
  });
  await manager.submit({
    inboundEventId: "event-1",
    externalIdentityHash: "user-1",
    text: "one",
  });
  await manager.submit({
    inboundEventId: "event-2",
    externalIdentityHash: "user-2",
    text: "two",
  });
  assert.equal(processManager.activeCount(), 1);
  assert.equal(
    jobStore.jobs.filter((job) => job.status === "queued").length,
    1,
  );
  processManager.emit("event", {
    conversationId: "conversation-project-1",
    type: "turn_completed",
    status: "completed",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(processManager.sent.length, 2);
  processManager.emit("event", {
    conversationId: "conversation-project-2",
    type: "turn_completed",
    status: "completed",
  });
  await new Promise((resolve) => setImmediate(resolve));
});

test("concurrent submit never claims beyond the global process limit", async () => {
  const { manager, processManager, jobStore } = managerFixture({
    maxConcurrentProcesses: 2,
  });

  await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      manager.submit({
        inboundEventId: `event-concurrent-${index}`,
        externalIdentityHash: `user-concurrent-${index}`,
        text: `task ${index}`,
      }),
    ),
  );

  assert.equal(processManager.activeCount(), 2);
  assert.equal(
    jobStore.jobs.filter((job) => job.status === "running").length,
    2,
  );
  assert.equal(
    jobStore.jobs.filter((job) => job.status === "queued").length,
    6,
  );
});

test("process open failure releases capacity and continues dispatch", async () => {
  const { manager, processManager, jobStore } = managerFixture({
    maxConcurrentProcesses: 1,
  });
  const open = processManager.open.bind(processManager);
  let failNextOpen = true;
  processManager.open = async (input) => {
    if (failNextOpen) {
      failNextOpen = false;
      throw Object.assign(new Error("open failed"), {
        errorCode: "CODEX_OPEN_FAILED",
      });
    }
    return open(input);
  };

  await Promise.all([
    manager.submit({
      inboundEventId: "event-open-failure",
      externalIdentityHash: "user-open-failure",
      text: "first",
    }),
    manager.submit({
      inboundEventId: "event-open-success",
      externalIdentityHash: "user-open-success",
      text: "second",
    }),
  ]);

  assert.equal(
    jobStore.jobs.filter((job) => job.status === "failed").length,
    1,
  );
  assert.equal(
    jobStore.jobs.filter((job) => job.status === "running").length,
    1,
  );
  assert.equal(processManager.activeCount(), 1);
});

test("cancel and timeout produce explicit terminal errors", async () => {
  const { manager, processManager, jobStore } = managerFixture();
  await manager.submit({
    inboundEventId: "event-1",
    externalIdentityHash: "user-1",
    text: "cancel me",
  });
  assert.equal(await manager.cancel("conversation-project-1"), true);
  assert.equal(jobStore.jobs[0].status, "canceled");

  await manager.submit({
    inboundEventId: "event-2",
    externalIdentityHash: "user-1",
    text: "timeout me",
  });
  await manager.timeout("job-2");
  assert.equal(jobStore.jobs[1].errorCode, "JOB_TIMEOUT");
  assert.equal(processManager.activeCount(), 0);
});

test("cancel still converges when Codex rejects turn interrupt", async () => {
  const { manager, processManager, jobStore } = managerFixture();
  await manager.submit({
    inboundEventId: "event-1",
    externalIdentityHash: "user-1",
    text: "cancel me",
  });
  processManager.cancel = async () => {
    throw Object.assign(new Error("CODEX_REQUEST_FAILED"), {
      errorCode: "CODEX_REQUEST_FAILED",
    });
  };

  assert.equal(await manager.cancel("conversation-project-1"), true);
  assert.equal(jobStore.jobs[0].status, "canceled");
  assert.equal(processManager.activeCount(), 0);
});

test("cancel wins when Codex completes while interrupt is pending", async () => {
  const { manager, processManager, jobStore } = managerFixture();
  const finished = [];
  manager.on("finished", (event) => finished.push(event));
  await manager.submit({
    inboundEventId: "event-1",
    externalIdentityHash: "user-1",
    text: "cancel me",
  });
  processManager.cancel = async (conversationId) => {
    processManager.emit("event", {
      conversationId,
      type: "turn_completed",
      status: "completed",
    });
    await new Promise((resolve) => setImmediate(resolve));
  };

  assert.equal(await manager.cancel("conversation-project-1"), true);
  assert.equal(jobStore.jobs[0].status, "canceled");
  assert.equal(jobStore.jobs[0].errorCode, "JOB_CANCELED");
  assert.equal(finished.length, 1);
  assert.equal(finished[0].status, "canceled");
});

test("Codex deltas and terminal events keep job state aligned", async () => {
  const { manager, processManager, jobStore } = managerFixture();
  const progress = [];
  const finished = [];
  manager.on("progress", (event) => progress.push(event));
  manager.on("finished", (event) => finished.push(event));
  await manager.submit({
    inboundEventId: "event-1",
    externalIdentityHash: "user-1",
    text: "run",
  });
  processManager.emit("event", {
    conversationId: "conversation-project-1",
    type: "agent_message_delta",
    delta: "hello ",
  });
  processManager.emit("event", {
    conversationId: "conversation-project-1",
    type: "agent_message_delta",
    delta: "world",
  });
  processManager.emit("event", {
    conversationId: "conversation-project-1",
    type: "turn_completed",
    status: "completed",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(progress.at(-1).text, "hello world");
  assert.equal(jobStore.jobs[0].result, "hello world");
  assert.equal(jobStore.jobs[0].status, "completed");
  assert.equal(finished[0].status, "completed");
});

test("unexpected process exit fails the active job", async () => {
  const { manager, processManager, jobStore } = managerFixture();
  await manager.submit({
    inboundEventId: "event-1",
    externalIdentityHash: "user-1",
    text: "run",
  });
  processManager.emit("event", {
    conversationId: "conversation-project-1",
    type: "process_exited",
    errorCode: "CODEX_PROCESS_EXITED",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(jobStore.jobs[0].status, "failed");
  assert.equal(jobStore.jobs[0].errorCode, "CODEX_PROCESS_EXITED");
});

test("Codex error categories become stable job error codes", async () => {
  const { manager, processManager, jobStore } = managerFixture();
  await manager.submit({
    inboundEventId: "event-1",
    externalIdentityHash: "user-1",
    text: "run",
  });
  processManager.emit("event", {
    conversationId: "conversation-project-1",
    type: "error",
    errorCategory: "responseStreamDisconnected",
    httpStatusCode: 502,
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(jobStore.jobs[0].status, "failed");
  assert.equal(
    jobStore.jobs[0].errorCode,
    "CODEX_RESPONSE_STREAM_DISCONNECTED",
  );
});

test("recovery emits interrupted running jobs for final delivery", async () => {
  const { manager, jobStore } = managerFixture();
  const interrupted = {
    id: "job-interrupted",
    conversationId: "conversation-interrupted",
    projectId: "project-interrupted",
    destinationHash: "hash-interrupted",
    destinationRef: "ref-interrupted",
    status: "uncertain",
  };
  jobStore.recoverInterrupted = async () => [interrupted];
  const finished = [];
  manager.on("finished", (event) => finished.push(event));

  await manager.recover();

  assert.deepEqual(finished, [
    {
      job: interrupted,
      status: "uncertain",
      errorCode: "JOB_INTERRUPTED",
    },
  ]);
});

test("job terminal state and final outbox commit in one transaction", async () => {
  const operations = [];
  const connection = {
    async query(sql) {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        operations.push(sql);
      } else if (sql.includes("SELECT status FROM jobs")) {
        operations.push("select-job");
        return { rows: [{ status: "running" }] };
      } else if (sql.includes("UPDATE jobs")) {
        operations.push("update-job");
      } else if (sql.includes("INSERT INTO job_history")) {
        operations.push("insert-history");
      }
      return { rows: [] };
    },
  };
  const store = new PostgresJobStore(
    { withConnection: async (operation) => operation(connection) },
    () => "job-unused",
    {
      outboxStore: {
        async enqueueWithConnection(receivedConnection, message) {
          assert.equal(receivedConnection, connection);
          operations.push(`insert-outbox:${message.idempotencyKey}`);
        },
      },
    },
  );

  await store.finish("job-one", "completed", {
    result: "answer",
    outbox: {
      jobId: "job-one",
      destinationHash: "hash-one",
      destinationRef: "ref-one",
      body: "answer",
      idempotencyKey: "job:job-one:final",
    },
  });

  assert.deepEqual(operations, [
    "BEGIN",
    "select-job",
    "update-job",
    "insert-history",
    "insert-outbox:job:job-one:final",
    "COMMIT",
  ]);
});
