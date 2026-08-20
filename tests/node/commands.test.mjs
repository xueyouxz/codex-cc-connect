import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { parseCommand } from "../../src/agent_gateway/commands/commandRouter.mjs";
import { PostgresJobStore } from "../../src/agent_gateway/jobs/jobStore.mjs";
import { RunManager } from "../../src/agent_gateway/application/jobCoordinator.mjs";

class CommandJobStore {
  constructor() {
    this.jobs = [];
  }

  async create(input) {
    const job = Object.freeze({
      id: `job-${this.jobs.length + 1}`,
      ...input,
      status: "queued",
    });
    this.jobs.push(job);
    return { created: true, job };
  }

  async findLatestForUser(userId, { retryable = false } = {}) {
    return (
      [...this.jobs]
        .reverse()
        .find(
          (job) =>
            !retryable ||
            ["failed", "canceled", "uncertain"].includes(job.status),
        ) ?? null
    );
  }

  async cancelQueued(jobId) {
    const index = this.jobs.findIndex(
      (job) => job.id === jobId && job.status === "queued",
    );
    if (index === -1) return false;
    this.jobs[index] = Object.freeze({
      ...this.jobs[index],
      status: "canceled",
    });
    return true;
  }

  async claimNext() {
    return null;
  }
  async recoverInterrupted() {
    return [];
  }
}

class CommandProcessManager extends EventEmitter {
  activeCount() {
    return 0;
  }
  async cancel() {}
  async close() {}
}

function commandFixture({ outboxStore = null } = {}) {
  const user = { id: "user-one" };
  const projects = new Map();
  const conversations = [];
  const jobStore = new CommandJobStore();
  const provisioner = {
    findOrCreateUser: async () => user,
    async start(event, { projectId }) {
      let project;
      if (projectId) {
        project = projects.get(projectId);
        if (!project || project.userId !== user.id || project.damaged) {
          throw new Error("PROJECT_NOT_FOUND");
        }
      } else {
        project = { id: `project-${projects.size + 1}`, userId: user.id };
        projects.set(project.id, project);
      }
      const conversation = {
        id: `conversation-${conversations.length + 1}`,
        userId: user.id,
        projectId: project.id,
      };
      conversations.push(conversation);
      return { user, project, conversation, created: true };
    },
  };
  const projectResolver = {
    list: async () => [...projects.values()],
    async resolve(userId, projectId) {
      const project = projects.get(projectId);
      if (!project || project.userId !== userId || project.damaged) {
        throw new Error("PROJECT_NOT_FOUND");
      }
      return project;
    },
    scholarAioEnvironment: () => ({}),
  };
  const conversationStore = {
    findLatestForUser: async () => conversations.at(-1) ?? null,
    findById: async (conversationId) =>
      conversations.find(
        (conversation) => conversation.id === conversationId,
      ) ?? null,
  };
  const manager = new RunManager({
    provisioner,
    conversationStore,
    projectResolver,
    jobStore,
    processManager: new CommandProcessManager(),
    maxConcurrentProcesses: 1,
    maxQueuedJobs: 10,
    outboxStore,
  });
  const event = (text, inboundEventId = `event-${text}`) => ({
    inboundEventId,
    externalIdentityHash: "hash-one",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
    text,
  });
  return { manager, projects, conversations, jobStore, event };
}

test("command parser routes supported commands and unknown slash commands", () => {
  assert.equal(parseCommand("hello"), null);
  assert.deepEqual(parseCommand(" /new project-one "), {
    name: "new",
    arguments: ["project-one"],
  });
  assert.equal(parseCommand("/unknown").name, "unknown");
});

test("new creates a project or starts a conversation in an owned project", async () => {
  const { manager, projects, conversations, event } = commandFixture();
  assert.equal(
    (await manager.submit(event("/new"))).status,
    "conversation_created",
  );
  assert.equal(projects.size, 1);
  assert.equal(conversations.length, 1);
  assert.equal(
    (await manager.submit(event("/new project-1", "event-existing"))).status,
    "conversation_created",
  );
  assert.equal(projects.size, 1);
  assert.equal(conversations.length, 2);
});

test("new uses one safe error for missing, foreign, and damaged projects", async () => {
  const { manager, projects, event } = commandFixture();
  projects.set("project-foreign", {
    id: "project-foreign",
    userId: "user-other",
  });
  projects.set("project-damaged", {
    id: "project-damaged",
    userId: "user-one",
    damaged: true,
  });
  const missing = await manager.submit(
    event("/new project-missing", "event-missing"),
  );
  const foreign = await manager.submit(
    event("/new project-foreign", "event-foreign"),
  );
  const damaged = await manager.submit(
    event("/new project-damaged", "event-damaged"),
  );
  assert.equal(missing.body, "项目不可用。请使用 /projects 查看可用项目。");
  assert.equal(foreign.body, missing.body);
  assert.equal(damaged.body, missing.body);
  assert.equal(
    JSON.stringify([missing, foreign, damaged]).includes("user-other"),
    false,
  );
});

test("projects and status expose only available control data", async () => {
  const { manager, projects, event } = commandFixture();
  await manager.submit(event("/new", "event-new"));
  projects.set("project-damaged", {
    id: "project-damaged",
    userId: "user-one",
    damaged: true,
  });
  const listed = await manager.submit(event("/projects", "event-projects"));
  assert.match(listed.body, /project-1/);
  assert.equal(listed.body.includes("project-damaged"), false);
  const status = await manager.submit(event("/status", "event-status"));
  assert.match(status.body, /conversation-1/);
  assert.match(status.body, /project-1/);
});

test("cancel cancels the latest queued job and retry links a new job", async () => {
  const { manager, jobStore, event } = commandFixture();
  const created = await manager.submit(event("/new", "event-new"));
  jobStore.jobs.push(
    Object.freeze({
      id: "job-original",
      conversationId: created.conversation.id,
      projectId: created.project.id,
      prompt: "original prompt",
      status: "queued",
    }),
  );
  assert.equal(
    (await manager.submit(event("/cancel", "event-cancel"))).status,
    "command_completed",
  );
  assert.equal(jobStore.jobs[0].status, "canceled");
  const retried = await manager.submit(event("/retry", "event-retry"));
  assert.equal(retried.status, "retry_queued");
  assert.equal(retried.job.parentJobId, "job-original");
  assert.equal(retried.job.prompt, "original prompt");
});

test("command results carry inbound event ids for durable idempotency", async () => {
  const { manager, event } = commandFixture();
  const accepted = [];
  manager.on("accepted", (value) => accepted.push(value));
  await manager.submit(event("/status", "event-status"));
  assert.deepEqual(
    accepted.map((value) => [value.type, value.inboundEventId]),
    [["command_result", "event-status"]],
  );
});

test("command result outbox is durable before submit completes", async () => {
  const messages = [];
  const { manager, event } = commandFixture({
    outboxStore: {
      async enqueue(message) {
        messages.push(message);
        return { id: "outbox-command", ...message };
      },
    },
  });

  const result = await manager.submit(
    event("/status", "event-durable-command"),
  );

  assert.equal(result.status, "command_completed");
  assert.equal(messages.length, 1);
  assert.equal(
    messages[0].idempotencyKey,
    "event:event-durable-command:command-result",
  );
});

test("PostgreSQL retry jobs persist their parent job id", async () => {
  const queries = [];
  const connection = {
    async query(sql, parameters = []) {
      queries.push({ sql, parameters });
      if (sql.includes("FROM jobs") && sql.includes("WHERE inbound_event_id")) {
        return { rows: [] };
      }
      if (sql.includes("count(*)")) {
        return { rows: [{ count: "0" }] };
      }
      if (sql.includes("INSERT INTO jobs")) {
        return {
          rows: [
            {
              id: parameters[0],
              inbound_event_id: parameters[1],
              conversation_id: parameters[2],
              project_id: parameters[3],
              parent_job_id: parameters[4],
              prompt: parameters[5],
              destination_hash: parameters[6],
              destination_ref: parameters[7],
              status: "queued",
              timeout_seconds: parameters[8],
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
  const store = new PostgresJobStore(
    { withConnection: async (operation) => operation(connection) },
    () => "job-retry",
  );
  const created = await store.create({
    inboundEventId: "event-retry",
    conversationId: "conversation-one",
    projectId: "project-one",
    parentJobId: "job-original",
    prompt: "try again",
    destinationHash: "hash-one",
    destinationRef: "ref-one",
  });

  assert.equal(created.job.parentJobId, "job-original");
  assert.match(
    queries.find((query) => query.sql.includes("INSERT INTO jobs")).sql,
    /parent_job_id/,
  );
});
