import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { formatJobResult } from "../../src/agent_gateway/delivery/resultFormatter.mjs";
import { PostgresConversationStore } from "../../src/agent_gateway/processes/conversationStore.mjs";
import { ProjectResolver } from "../../src/agent_gateway/projects/projectResolver.mjs";
import { migrateWorkspace } from "../../src/agent_gateway/projects/workspaceMigration.mjs";

class MemoryProjectStore {
  constructor() {
    this.projects = new Map();
  }
  async userExists(userId) {
    return userId === "user-one";
  }
  async reserve(project) {
    if (this.projects.has(project.id)) throw new Error("duplicate");
    this.projects.set(project.id, { ...project });
  }
  async markReady(projectId) {
    this.projects.get(projectId).initializationStatus = "ready";
  }
  async markFailed(projectId) {
    this.projects.get(projectId).initializationStatus = "failed";
  }
  async resolve(userId, projectId) {
    const project = this.projects.get(projectId);
    return project?.userId === userId ? project : null;
  }
  async list(userId) {
    return [...this.projects.values()].filter(
      (project) => project.userId === userId,
    );
  }
}

test("long results are stored in the current project", async (context) => {
  const projectPath = await mkdtemp(path.join(os.tmpdir(), "stage3-result-"));
  context.after(() => rm(projectPath, { recursive: true, force: true }));
  const result = await formatJobResult({
    jobId: "job-one",
    output: "x".repeat(300),
    projectPath,
    maxMessageCharacters: 120,
  });
  assert.equal(result.storedResult, "RESULT_FILE:outputs/job-one.md");
  assert.match(result.deliveryResult, /outputs\/job-one\.md/);
  assert.equal(
    (await readFile(path.join(projectPath, "outputs", "job-one.md"), "utf8"))
      .length,
    301,
  );
});

test("startup recovery resets persisted process state without deleting thread ids", async () => {
  const queries = [];
  const store = new PostgresConversationStore({
    async query(sql) {
      queries.push(sql);
      return { rows: [{ id: "conversation-one" }] };
    },
  });
  assert.deepEqual(await store.recoverInterrupted(), ["conversation-one"]);
  assert.match(queries[0], /SET process_state = 'stopped'/);
  assert.equal(queries[0].includes("codex_thread_id = NULL"), false);
});

test("workspace migration copies checksummed content and preserves source", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "stage3-migration-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, "workspace", "legacy");
  await writeFile(path.join(root, "placeholder"), "keep");
  await mkdir(path.join(sourcePath, "refs"), { recursive: true });
  await writeFile(
    path.join(sourcePath, "refs", "papers.json"),
    '{"schema_version":1,"papers":[]}\n',
  );
  await writeFile(path.join(sourcePath, "draft.md"), "original\n");
  const resolver = new ProjectResolver({
    projectsRoot: path.join(root, "projects"),
    store: new MemoryProjectStore(),
  });
  const migrated = await migrateWorkspace({
    resolver,
    userId: "user-one",
    projectId: "project-one",
    sourcePath,
    displayName: "Legacy",
  });
  assert.equal(
    await readFile(path.join(sourcePath, "draft.md"), "utf8"),
    "original\n",
  );
  assert.equal(
    await readFile(path.join(migrated.project.path, "draft.md"), "utf8"),
    "original\n",
  );
  assert.match(
    await readFile(path.join(migrated.project.path, "workspace.yaml"), "utf8"),
    /project-one/,
  );
  await assert.rejects(() =>
    resolver.importExisting("user-one", "project-one", sourcePath),
  );
});
